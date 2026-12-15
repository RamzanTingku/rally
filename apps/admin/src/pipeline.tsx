import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type DragEvent } from "react";
import { api, ApiError } from "./api";
import { Duplicates } from "./duplicates";
import { NewQuoteDialog, quoteNumber } from "./quotes";
import { useNavigate, useRouterState, Link } from "@tanstack/react-router";
import { useI18n, type MessageKey } from "./i18n";
import { EVENT_LABELS, type Lead } from "./inbox";
import { useSession } from "./session";
import { ReplyWriter, useAiOn } from "./ai";
import { Avatar, STAGE_COLOR, StagePill } from "./ui";

const STAGES = ["new", "contacted", "qualified", "quoted", "won", "lost"] as const;
type Stage = (typeof STAGES)[number];
const COLOR = STAGE_COLOR as Record<Stage, string>;

interface TimelineEntry {
  id: string;
  kind: string;
  data: {
    from?: string;
    to?: string;
    reason?: string;
    form?: string;
    text?: string;
    dueAt?: string;
    quoteId?: string;
    number?: number;
    via?: string;
    revision?: number;
    comment?: string;
    name?: string;
    phone?: string;
  };
  createdAt: string;
}

/** FR-3.12: the pipeline board. Drag a card, or use its "Move to" list; Lost asks why. */
export function PipelinePage() {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const qc = useQueryClient();
  const token = session?.accessToken ?? "";
  const key = ["leads", session?.tenantId];
  const leads = useQuery({
    queryKey: key,
    queryFn: () => api<{ leads: Lead[] }>("/leads", { token }),
    refetchInterval: 30_000,
    enabled: Boolean(token),
  });
  const [losing, setLosing] = useState<Lead | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  // A link to /pipeline?lead=… (from a mention) opens that lead's panel.
  const href = useRouterState({ select: (s) => s.location.href });
  useEffect(() => {
    const lead = new URLSearchParams(href.split("?")[1] ?? "").get("lead");
    if (lead) setOpen(lead);
  }, [href]);
  const [over, setOver] = useState<Stage | null>(null);
  const [error, setError] = useState<string | null>(null);

  const move = useMutation({
    mutationFn: (v: { id: string; stage: Stage; lostReason?: string }) =>
      api(`/leads/${v.id}/stage`, {
        method: "PATCH",
        token,
        body: { stage: v.stage, ...(v.lostReason ? { lostReason: v.lostReason } : {}) },
      }),
    // The card moves at once; if the server says no, it goes back.
    onMutate: async (v) => {
      setError(null);
      await qc.cancelQueries({ queryKey: key });
      const before = qc.getQueryData<{ leads: Lead[] }>(key);
      qc.setQueryData<{ leads: Lead[] }>(key, (d) =>
        d
          ? {
              leads: d.leads.map((l) =>
                l.id === v.id ? { ...l, stage: v.stage, lostReason: v.lostReason ?? null } : l,
              ),
            }
          : d,
      );
      return { before };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.before) qc.setQueryData(key, ctx.before);
      setError(e instanceof ApiError ? e.message : String(e));
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: key });
      void qc.invalidateQueries({ queryKey: ["lead"] });
    },
  });

  const request = (lead: Lead, stage: Stage) => {
    if (lead.stage === stage) return;
    if (stage === "lost") setLosing(lead);
    else move.mutate({ id: lead.id, stage });
  };
  const onDrop = (stage: Stage) => (e: DragEvent) => {
    e.preventDefault();
    const lead = leads.data?.leads.find((l) => l.id === e.dataTransfer.getData("text/plain"));
    if (lead) request(lead, stage);
  };

  return (
    <main className="r-page" style={{ maxWidth: "none" }}>
      <header>
        <div>
          <h1 style={{ fontFamily: "var(--font-heading)" }}>{t("nav.pipeline")}</h1>
          <p className="r-sub">{t("pipeline.lead")}</p>
        </div>
      </header>
      {error && (
        <p role="alert" style={{ color: "#8a1c12" }}>
          {error}
        </p>
      )}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: `repeat(${STAGES.length}, minmax(168px, 1fr))`,
          gap: 12,
          overflowX: "auto",
        }}
      >
        {STAGES.map((stage) => {
          const cards = leads.data?.leads.filter((l) => l.stage === stage) ?? [];
          return (
            <section
              key={stage}
              aria-label={t(`stage.${stage}` as MessageKey)}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(stage);
              }}
              onDragLeave={() => setOver((o) => (o === stage ? null : o))}
              onDrop={(e) => {
                setOver(null);
                onDrop(stage)(e);
              }}
              className={`r-col${over === stage ? " r-over" : ""}`}
              style={{ padding: 10, minHeight: 420, borderTop: `3px solid ${COLOR[stage]}` }}
            >
              <h2
                style={{
                  fontSize: 13,
                  margin: "4px 4px 12px",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  textTransform: "uppercase",
                  letterSpacing: ".05em",
                }}
              >
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: COLOR[stage] }} />
                <span>{t(`stage.${stage}` as MessageKey)}</span>
                <span
                  style={{
                    marginLeft: "auto",
                    background: "#fff",
                    border: "1px solid var(--line)",
                    borderRadius: 999,
                    padding: "0 8px",
                    fontSize: 12,
                    color: "var(--color-muted)",
                  }}
                >
                  {cards.length}
                </span>
              </h2>
              {cards.map((l) => (
                <article
                  key={l.id}
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData("text/plain", l.id)}
                  aria-label={l.name}
                  className="r-lead"
                  style={{ padding: 12, marginBottom: 10, cursor: "grab" }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
                    <Avatar name={l.name} size={28} />
                    <button type="button" onClick={() => setOpen(l.id)} style={linkish}>
                      {l.name}
                    </button>
                  </div>
                  <div style={{ fontSize: 13, color: "var(--color-muted)" }}>
                    {(l.answers.eventType && EVENT_LABELS[l.answers.eventType]?.[lang]) ?? "—"}
                    {l.answers.guests !== undefined ? ` · ${l.answers.guests}` : ""}
                  </div>
                  {l.lostReason && (
                    <div
                      style={{
                        fontSize: 12,
                        color: "#b3261e",
                        background: "#b3261e10",
                        borderRadius: 6,
                        padding: "3px 8px",
                        marginTop: 6,
                      }}
                    >
                      {l.lostReason}
                    </div>
                  )}
                  <label
                    className="r-move"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: 12,
                      marginTop: 10,
                      paddingTop: 8,
                      borderTop: "1px dashed var(--line)",
                      color: "var(--color-muted)",
                    }}
                  >
                    {t("pipeline.moveTo")}{" "}
                    <select
                      value={l.stage}
                      onChange={(e) => request(l, e.target.value as Stage)}
                      style={{ font: "inherit", fontSize: 12, height: 28, padding: "0 4px", flex: 1, minWidth: 0 }}
                    >
                      {STAGES.map((s) => (
                        <option key={s} value={s}>
                          {t(`stage.${s}` as MessageKey)}
                        </option>
                      ))}
                    </select>
                  </label>
                </article>
              ))}
            </section>
          );
        })}
      </div>
      {losing && (
        <LostDialog
          lead={losing}
          onCancel={() => setLosing(null)}
          onConfirm={(reason) => {
            move.mutate({ id: losing.id, stage: "lost", lostReason: reason });
            setLosing(null);
          }}
        />
      )}
      {open && <LeadPanel id={open} onClose={() => setOpen(null)} />}
    </main>
  );
}

function LostDialog({
  lead,
  onCancel,
  onConfirm,
}: {
  lead: Lead;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState("");
  return (
    <div role="dialog" aria-modal="true" aria-label={t("pipeline.lostTitle")} style={backdrop}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (reason.trim()) onConfirm(reason.trim());
        }}
        style={{ ...panelBox, width: 420 }}
        className="r-pop"
      >
        <h2 style={{ marginTop: 0, fontFamily: "var(--font-heading)" }}>{t("pipeline.lostTitle")}</h2>
        <p style={{ color: "var(--color-muted)" }}>{lead.name}</p>
        <label style={{ display: "flex", flexDirection: "column", gap: 6, fontWeight: 600, fontSize: 13 }}>
          {t("pipeline.lostReason")}
          <input
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={200}
            required
            style={{ height: 40, padding: "0 10px", font: "inherit" }}
          />
        </label>
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16 }}>
          <button type="button" onClick={onCancel} style={btn}>
            {t("pipeline.cancel")}
          </button>
          <button
            type="submit"
            disabled={!reason.trim()}
            style={{ ...btn, background: "#8a1c12", color: "#fff", border: 0 }}
          >
            {t("pipeline.markLost")}
          </button>
        </div>
      </form>
    </div>
  );
}

/** FR-3.13 (first slice): what the client asked for and everything that has happened since. */
function LeadPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const locale = lang === "bn" ? "bn-BD" : "en-GB";
  const lead = useQuery({
    queryKey: ["lead", id],
    queryFn: () => api<Lead & { timeline: TimelineEntry[] }>(`/leads/${id}`, { token: session?.accessToken ?? "" }),
  });
  const stage = (s?: string) => (s ? t(`stage.${s}` as MessageKey) : "");
  // Names for "given to" lines in the timeline (FR-3.15).
  const team = useQuery({
    queryKey: ["team"],
    queryFn: () => api<{ members: { userId: string; name: string }[] }>("/team", { token: session?.accessToken ?? "" }),
    enabled: Boolean(session?.accessToken),
  });
  const people = new Map((team.data?.members ?? []).map((m) => [m.userId, m.name]));
  const [quoting, setQuoting] = useState(false);
  const aiOn = useAiOn();
  const navigate = useNavigate();
  return (
    <aside
      role="dialog"
      aria-label={lead.data?.name ?? ""}
      style={{
        position: "fixed",
        top: 0,
        right: 0,
        bottom: 0,
        width: 460,
        background: "#fff",
        boxShadow: "-12px 0 40px rgba(16,24,40,.18)",
        padding: 28,
        overflowY: "auto",
        zIndex: 10,
      }}
      className="r-drawer"
    >
      <button type="button" onClick={onClose} aria-label={t("pipeline.close")} style={{ ...btn, float: "right" }}>
        ×
      </button>
      {lead.data && (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 10 }}>
            <Avatar name={lead.data.name} size={48} />
            <div>
              <h2 style={{ fontFamily: "var(--font-heading)", margin: 0 }}>{lead.data.name}</h2>
              <StagePill stage={lead.data.stage} label={stage(lead.data.stage)} />
            </div>
          </div>
          <p style={{ margin: 0 }}>
            <a
              className="r-phone"
              href={`https://wa.me/${lead.data.phone.replace(/^\+/, "")}`}
              target="_blank"
              rel="noreferrer"
            >
              {lead.data.phone}
            </a>
            {lead.data.email ? ` · ${lead.data.email}` : ""}
          </p>
          <button type="button" style={{ ...btn, margin: "12px 0 4px" }} onClick={() => setQuoting(true)}>
            📄 {t("lead.makeQuote")}
          </button>
          {quoting && (
            <NewQuoteDialog
              initial={{
                clientName: lead.data.name,
                clientPhone: lead.data.phone,
                clientEmail: lead.data.email,
                title:
                  (lead.data.answers.eventType && EVENT_LABELS[lead.data.answers.eventType]?.[lang]) || lead.data.name,
                eventDate: lead.data.answers.eventDate ?? null,
                guests: Number(lead.data.answers.guests ?? 0) || 0,
                leadId: lead.data.id,
              }}
              onClose={() => setQuoting(false)}
              onCreated={(quoteId) => void navigate({ to: "/quotes/$quoteId", params: { quoteId } })}
            />
          )}
          <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "6px 12px", fontSize: 14 }}>
            <dt style={dt}>{t("inbox.what")}</dt>
            <dd style={dd}>
              {(lead.data.answers.eventType && EVENT_LABELS[lead.data.answers.eventType]?.[lang]) ?? "—"}
            </dd>
            {lead.data.answers.eventDate && (
              <>
                <dt style={dt}>{t("pipeline.date")}</dt>
                <dd style={dd}>
                  {new Date(lead.data.answers.eventDate).toLocaleDateString(locale, { dateStyle: "medium" })}
                </dd>
              </>
            )}
            {lead.data.answers.guests !== undefined && (
              <>
                <dt style={dt}>{t("pipeline.guests")}</dt>
                <dd style={dd}>{lead.data.answers.guests}</dd>
              </>
            )}
            {lead.data.answers.message && (
              <>
                <dt style={dt}>{t("pipeline.message")}</dt>
                <dd style={dd}>{lead.data.answers.message}</dd>
              </>
            )}
          </dl>
          {aiOn && <ReplyWriter key={id} lead={lead.data} />}
          <FollowUp leadId={id} />
          <Duplicates leadId={id} />
          <h3 style={{ fontSize: 15 }}>{t("pipeline.timeline")}</h3>
          <ol
            className="r-timeline"
            style={{ listStyle: "none", padding: 0, margin: "0 0 0 6px", borderLeft: "2px solid var(--line)" }}
          >
            {lead.data.timeline.map((e) => (
              <li key={e.id} style={{ padding: "4px 0 16px 20px", position: "relative" }}>
                <div style={{ fontSize: 14 }}>
                  {e.kind === "submitted" ? (
                    t("pipeline.submitted").replace("{form}", e.data.form ?? "")
                  ) : e.kind === "note" ? (
                    `📝 ${e.data.text ?? ""}`
                  ) : e.kind === "quote-drafted" && e.data.quoteId ? (
                    <>
                      📄 {t("lead.quoteDrafted")}{" "}
                      <Link to="/quotes/$quoteId" params={{ quoteId: e.data.quoteId }}>
                        {quoteNumber(e.data.number ?? 0)}
                      </Link>
                    </>
                  ) : (e.kind === "quote-sent" || e.kind === "quote-accepted" || e.kind === "changes-requested") &&
                    e.data.quoteId ? (
                    <>
                      {e.kind === "quote-sent" ? "📤" : e.kind === "quote-accepted" ? "✅" : "✏️"}{" "}
                      {t(
                        e.kind === "quote-sent"
                          ? "lead.quoteSent"
                          : e.kind === "quote-accepted"
                            ? "lead.quoteAccepted"
                            : "lead.changesRequested",
                      )}{" "}
                      <Link to="/quotes/$quoteId" params={{ quoteId: e.data.quoteId }}>
                        {quoteNumber(e.data.number ?? 0, e.data.revision)}
                      </Link>
                      {e.kind === "quote-sent" && ` · ${t(`quote.via.${e.data.via ?? "link"}` as MessageKey)}`}
                      {e.kind === "quote-accepted" && e.data.name && ` · ${e.data.name}`}
                      {e.kind === "changes-requested" && e.data.comment && (
                        <div style={{ color: "var(--color-muted)", whiteSpace: "pre-line" }}>“{e.data.comment}”</div>
                      )}
                    </>
                  ) : e.kind === "merged" ? (
                    `🔗 ${t("dup.mergedIn")
                      .replace("{name}", e.data.name ?? "")
                      .replace("{phone}", e.data.phone ?? "")}`
                  ) : e.kind === "assigned" ? (
                    `👤 ${t("lead.assigned").replace("{name}", people.get(e.data.to ?? "") ?? "")}`
                  ) : e.kind === "reminder-set" ? (
                    `⏰ ${e.data.text ?? ""} · ${new Date(e.data.dueAt ?? "").toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`
                  ) : (
                    `${stage(e.data.from)} → ${stage(e.data.to)}${e.data.reason ? ` (${e.data.reason})` : ""}`
                  )}
                </div>
                <div style={{ fontSize: 12, color: "var(--color-muted)" }}>
                  {new Date(e.createdAt).toLocaleString(locale, {
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
    </aside>
  );
}

/** FR-3.13: add a note, or set yourself a reminder, from the lead panel. */
function FollowUp({ leadId }: { leadId: string }) {
  const { t } = useI18n();
  const { session } = useSession();
  const qc = useQueryClient();
  const token = session?.accessToken ?? "";
  const [note, setNote] = useState("");
  const [remind, setRemind] = useState({ text: "", at: "" });
  // Teammates to @mention (FR-3.13): a mention notifies them.
  const team = useQuery({
    queryKey: ["team"],
    queryFn: () => api<{ members: { userId: string; name: string; you: boolean }[] }>("/team", { token }),
    enabled: Boolean(token),
  });
  const others = (team.data?.members ?? []).filter((m) => !m.you);
  const [error, setError] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: (v: { path: string; body: object }) =>
      api(`/leads/${leadId}/${v.path}`, { method: "POST", token, body: v.body }),
    onSuccess: () => {
      setError(null);
      void qc.invalidateQueries({ queryKey: ["lead", leadId] });
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : String(e)),
  });
  return (
    <div style={{ display: "grid", gap: 10, margin: "16px 0" }}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!note.trim()) return;
          const mentions = others.filter((m) => note.includes(`@${m.name}`)).map((m) => m.userId);
          send.mutate({ path: "notes", body: { text: note.trim(), mentions } });
          setNote("");
        }}
        style={{ display: "flex", gap: 6, flexWrap: "wrap" }}
      >
        <input
          aria-label={t("lead.note")}
          placeholder={t("lead.note")}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={2000}
          style={field}
        />
        <button type="submit" disabled={!note.trim()} style={btn}>
          {t("lead.addNote")}
        </button>
        {others.length > 0 && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", fontSize: 13, width: "100%" }}>
            <span style={{ color: "var(--color-muted)" }}>{t("lead.mention")}</span>
            {others.map((m) => (
              <button
                key={m.userId}
                type="button"
                aria-label={`${t("lead.mention")} ${m.name}`}
                onClick={() => setNote((n) => `${n}${n && !n.endsWith(" ") ? " " : ""}@${m.name} `)}
                style={{ ...btn, minHeight: 28, padding: "2px 10px", fontSize: 13 }}
              >
                @{m.name}
              </button>
            ))}
          </div>
        )}
      </form>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!remind.text.trim() || !remind.at) return;
          send.mutate({
            path: "reminders",
            body: { text: remind.text.trim(), dueAt: new Date(remind.at).toISOString() },
          });
          setRemind({ text: "", at: "" });
        }}
        style={{ display: "flex", gap: 6, flexWrap: "wrap" }}
      >
        <input
          aria-label={t("lead.remindWhat")}
          placeholder={t("lead.remindWhat")}
          value={remind.text}
          onChange={(e) => setRemind({ ...remind, text: e.target.value })}
          maxLength={300}
          style={field}
        />
        <input
          type="datetime-local"
          aria-label={t("lead.remindWhen")}
          value={remind.at}
          onChange={(e) => setRemind({ ...remind, at: e.target.value })}
          style={{ ...field, flex: "0 0 auto" }}
        />
        <button type="submit" disabled={!remind.text.trim() || !remind.at} style={btn}>
          {t("lead.setReminder")}
        </button>
      </form>
      {error && (
        <p role="alert" style={{ color: "#8a1c12", margin: 0 }}>
          {error}
        </p>
      )}
    </div>
  );
}

const field = {
  flex: 1,
  minWidth: 120,
  height: 36,
  padding: "0 10px",
  font: "inherit",
  borderRadius: 8,
  border: "1.5px solid #d8d5cc",
} as const;
const linkish = {
  background: "none",
  border: 0,
  padding: 0,
  font: "inherit",
  fontWeight: 600,
  cursor: "pointer",
  textAlign: "left",
} as const;
const btn = {
  padding: "6px 12px",
  borderRadius: 8,
  border: "1.5px solid #d8d5cc",
  background: "#fff",
  font: "inherit",
  cursor: "pointer",
} as const;
const backdrop = {
  backdropFilter: "blur(2px)",
  zIndex: 30,
  position: "fixed",
  inset: 0,
  background: "rgba(0,0,0,.35)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
} as const;
const panelBox = { background: "#fff", borderRadius: 16, padding: 28, boxShadow: "var(--shadow-2)" } as const;
const dt = { color: "var(--color-muted)" } as const;
const dd = { margin: 0 } as const;
