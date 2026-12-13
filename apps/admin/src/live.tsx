import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { api } from "./api";
import { useEffect, useState } from "react";
import { io } from "socket.io-client";
import { useI18n } from "./i18n";
import { useSession } from "./session";

const SOCKET_URL = (import.meta.env.VITE_SOCKET_URL as string | undefined) ?? "";

/**
 * Listens for this agency's live events (TDD §8) and refreshes what they touch. A new enquiry also shows
 * a short notice. Polling stays on as a slow fallback, so a dropped socket only delays things.
 */
export function LiveUpdates() {
  const { t } = useI18n();
  const { session } = useSession();
  const qc = useQueryClient();
  const [notice, setNotice] = useState<string | null>(null);
  const token = session?.accessToken;
  const tenantId = session?.tenantId;

  useEffect(() => {
    if (!token || !tenantId) return;
    const socket = io(SOCKET_URL, { auth: { token }, transports: ["websocket"] });
    socket.on("lead.created", () => {
      void qc.invalidateQueries({ queryKey: ["leads"] });
      setNotice(t("live.newLead"));
    });
    return () => {
      socket.disconnect();
    };
  }, [token, tenantId, qc, t]);

  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(id);
  }, [notice]);

  return notice ? (
    <div
      role="status"
      style={{
        position: "fixed",
        right: 24,
        bottom: 24,
        background: "#1b1f24",
        color: "#fff",
        padding: "12px 16px",
        borderRadius: 10,
        boxShadow: "0 8px 24px rgba(0,0,0,.2)",
      }}
    >
      {notice}
    </div>
  ) : null;
}

interface DueReminder {
  id: string;
  leadId: string;
  leadName: string;
  dueAt: string;
  text: string;
}

interface Mention {
  id: string;
  leadId: string;
  leadName: string;
  byUserId: string;
  text: string;
  at: string;
}

/** FR-3.13: your follow-up reminders, shown when they come due (checked every 30 s) until you mark them done. */
export function ReminderAlerts() {
  const { t } = useI18n();
  const { session } = useSession();
  const qc = useQueryClient();
  const token = session?.accessToken ?? "";
  const due = useQuery({
    queryKey: ["reminders", session?.tenantId],
    queryFn: () => api<{ reminders: DueReminder[] }>("/reminders/due", { token }),
    refetchInterval: 30_000,
    enabled: Boolean(token && session?.tenantId),
  });
  const done = useMutation({
    mutationFn: (id: string) => api(`/reminders/${id}/done`, { method: "POST", token, body: {} }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["reminders"] }),
  });
  const list = due.data?.reminders ?? [];
  // FR-3.13: notes that @mention you, until you mark them seen.
  const mentions = useQuery({
    queryKey: ["mentions", session?.tenantId],
    queryFn: () => api<{ mentions: Mention[] }>("/mentions", { token }),
    refetchInterval: 30_000,
    enabled: Boolean(token && session?.tenantId),
  });
  const team = useQuery({
    queryKey: ["team"],
    queryFn: () => api<{ members: { userId: string; name: string }[] }>("/team", { token }),
    enabled: Boolean(token && (mentions.data?.mentions.length ?? 0) > 0),
  });
  const seen = useMutation({
    mutationFn: (id: string) => api(`/mentions/${id}/seen`, { method: "POST", token, body: {} }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["mentions"] }),
  });
  const router = useRouter();
  const notes = mentions.data?.mentions ?? [];
  const nameOf = (id: string) => team.data?.members.find((m) => m.userId === id)?.name ?? t("mention.someone");
  if (list.length === 0 && notes.length === 0) return null;
  return (
    <section
      aria-label={t("reminders.title")}
      style={{ position: "fixed", right: 24, top: 24, width: 340, display: "grid", gap: 8, zIndex: 20 }}
    >
      {list.map((r) => (
        <div
          key={r.id}
          role="alert"
          style={{
            background: "#fff7e6",
            border: "1.5px solid #f2a33a",
            borderRadius: 10,
            padding: 12,
            boxShadow: "0 8px 24px rgba(0,0,0,.12)",
          }}
        >
          <div style={{ fontWeight: 700 }}>⏰ {r.text}</div>
          <div style={{ fontSize: 13, color: "var(--color-muted)" }}>{r.leadName}</div>
          <button
            type="button"
            onClick={() => done.mutate(r.id)}
            style={{
              marginTop: 8,
              padding: "4px 10px",
              borderRadius: 8,
              border: "1.5px solid #d8d5cc",
              background: "#fff",
              font: "inherit",
              cursor: "pointer",
            }}
          >
            {t("reminders.done")}
          </button>
        </div>
      ))}
      {notes.map((m) => (
        <div
          key={m.id}
          role="alert"
          style={{
            background: "#eef4ff",
            border: "1.5px solid #7aa2f7",
            borderRadius: 10,
            padding: 12,
            boxShadow: "0 8px 24px rgba(0,0,0,.12)",
          }}
        >
          <div style={{ fontWeight: 700 }}>
            💬 {t("mention.title").replace("{name}", nameOf(m.byUserId)).replace("{lead}", m.leadName)}
          </div>
          <div style={{ fontSize: 13, color: "var(--color-muted)", marginTop: 2 }}>{m.text}</div>
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button
              type="button"
              onClick={() => {
                seen.mutate(m.id);
                router.history.push(`/pipeline?lead=${m.leadId}`);
              }}
              style={{
                padding: "4px 10px",
                borderRadius: 8,
                border: "1.5px solid #d8d5cc",
                background: "#fff",
                font: "inherit",
                cursor: "pointer",
              }}
            >
              {t("mention.open")}
            </button>
            <button
              type="button"
              onClick={() => seen.mutate(m.id)}
              style={{
                padding: "4px 10px",
                borderRadius: 8,
                border: "1.5px solid #d8d5cc",
                background: "#fff",
                font: "inherit",
                cursor: "pointer",
              }}
            >
              {t("mention.seen")}
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}
